package resources

import (
	"context"
	"errors"
	"fmt"
	"testing"

	"github.com/gotidy/ptr"
	"github.com/stretchr/testify/assert"
	"go.uber.org/mock/gomock"
	"go.uber.org/ratelimit"

	"github.com/aws/aws-sdk-go-v2/service/continuum"
	continuumtypes "github.com/aws/aws-sdk-go-v2/service/continuum/types"
	"github.com/aws/smithy-go"

	liberrors "github.com/ekristen/libnuke/pkg/errors"

	"github.com/ekristen/aws-nuke/v3/mocks/mock_continuum"
	"github.com/ekristen/aws-nuke/v3/pkg/nuke"
)

func init() {
	// Mocked calls don't count toward the service quota, so the tests aren't paced.
	continuumRateLimit = ratelimit.NewUnlimited()
}

// continuumTestOpts are lister options for a region every Continuum resource is in.
var continuumTestOpts = &nuke.ListerOpts{
	Region: &nuke.Region{
		Name: "us-east-1",
	},
	AccountID: testListerOpts.AccountID,
	Logger:    testListerOpts.Logger,
}

// continuumSupplyChainOnlyOpts are lister options for a region only the supply chain resources are in.
var continuumSupplyChainOnlyOpts = &nuke.ListerOpts{
	Region: &nuke.Region{
		Name: "eu-central-1",
	},
	AccountID: testListerOpts.AccountID,
	Logger:    testListerOpts.Logger,
}

// continuumUnsupportedOpts are lister options for a region no Continuum resource is in.
var continuumUnsupportedOpts = &nuke.ListerOpts{
	Region: &nuke.Region{
		Name: "us-east-2",
	},
	AccountID: testListerOpts.AccountID,
	Logger:    testListerOpts.Logger,
}

// testContinuumOpErr wraps an error the way the SDK client returns it.
func testContinuumOpErr(operation string, err error) error {
	return &smithy.OperationError{
		ServiceID:     "Continuum",
		OperationName: operation,
		Err:           err,
	}
}

func testContinuumNotFound(operation string) error {
	return testContinuumOpErr(operation, &continuumtypes.ResourceNotFoundException{Message: ptr.String("not found")})
}

func testContinuumConflict(operation string) error {
	return testContinuumOpErr(operation, &continuumtypes.ConflictException{Message: ptr.String("conflict")})
}

func testContinuumAccessDenied(operation string) error {
	return testContinuumOpErr(operation, &continuumtypes.AccessDeniedException{Message: ptr.String("denied")})
}

func testContinuumThrottled(operation string) error {
	return testContinuumOpErr(operation, &continuumtypes.ThrottlingException{Message: ptr.String("slow down")})
}

// assertContinuumPlainError checks that err is a plain error: neither a hold nor a wait, so the item fails and
// is retried, and nil isn't returned.
func assertContinuumPlainError(t *testing.T, err error) {
	t.Helper()

	assert.Error(t, err)

	var hold liberrors.ErrHoldResource
	assert.False(t, errors.As(err, &hold), "unexpected hold: %v", err)

	var wait liberrors.ErrWaitResource
	assert.False(t, errors.As(err, &wait), "unexpected wait: %v", err)
}

func assertContinuumNotSkipped(t *testing.T, err error) {
	t.Helper()

	var skip liberrors.ErrSkipRequest
	assert.False(t, errors.As(err, &skip), "unexpected skip: %v", err)
}

func Test_Mock_Continuum_IsSupportedRegion(t *testing.T) {
	core := &Continuum{}
	supplyChain := &ContinuumSupplyChain{}

	// Every region a resource is in must be listed, or resources there would be skipped silently.
	for _, region := range []string{"us-east-1", "us-west-2"} {
		assert.True(t, core.IsSupportedRegion(region), region)
		assert.True(t, supplyChain.IsSupportedRegion(region), region)
	}

	assert.False(t, core.IsSupportedRegion("eu-central-1"))
	assert.True(t, supplyChain.IsSupportedRegion("eu-central-1"))

	unsupported := []string{"us-east-2", "us-west-1", "eu-west-1", "ap-southeast-1", "us-gov-west-1", "cn-north-1", "global", ""}
	for _, region := range unsupported {
		assert.False(t, core.IsSupportedRegion(region), region)
		assert.False(t, supplyChain.IsSupportedRegion(region), region)
	}
}

func Test_Mock_Continuum_Tags(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_continuum.NewMockContinuumAPI(ctrl)
	arn := ptr.String("arn:aws:continuum:us-east-1:012345678901:integrations/integration-1")

	gomock.InOrder(
		mockSvc.EXPECT().
			ListTagsForResource(gomock.Any(), gomock.Eq(&continuum.ListTagsForResourceInput{
				ResourceArn: arn,
			})).
			Return(&continuum.ListTagsForResourceOutput{Tags: map[string]string{"env": "test"}}, nil),
		mockSvc.EXPECT().
			ListTagsForResource(gomock.Any(), gomock.Any()).
			Return(nil, testContinuumThrottled("ListTagsForResource")),
	)

	a.Equal(map[string]string{"env": "test"}, continuumTags(context.TODO(), mockSvc, continuumTestOpts.Logger, arn))

	// A failed lookup keeps the resource without tags.
	a.Nil(continuumTags(context.TODO(), mockSvc, continuumTestOpts.Logger, arn))
}

func Test_Mock_Continuum_DisplayName(t *testing.T) {
	a := assert.New(t)

	a.Equal("name", continuumDisplayName(ptr.String("name"), ptr.String("id")))
	a.Equal("id", continuumDisplayName(nil, ptr.String("id")))
	a.Equal("id", continuumDisplayName(ptr.String(""), ptr.String("id")))
	a.Equal("", continuumDisplayName(nil, nil))
}

func Test_Mock_Continuum_ErrorKinds(t *testing.T) {
	a := assert.New(t)

	a.True(continuumIsNotFound(testContinuumNotFound("GetEnvironment")))
	a.False(continuumIsNotFound(testContinuumConflict("DeleteEnvironment")))
	a.False(continuumIsNotFound(nil))

	a.True(continuumIsConflict(testContinuumConflict("DeleteEnvironment")))
	a.False(continuumIsConflict(testContinuumNotFound("GetEnvironment")))
	a.False(continuumIsConflict(nil))
}

func Test_Mock_Continuum_StopResult(t *testing.T) {
	cases := []struct {
		name    string
		err     error
		done    bool
		wantErr bool
	}{
		{name: "accepted", err: nil, done: false},
		{name: "conflict", err: testContinuumConflict("StopPentestJob"), done: false},
		{name: "gone", err: testContinuumNotFound("StopPentestJob"), done: true},
		{name: "other error", err: testContinuumAccessDenied("StopPentestJob"), wantErr: true},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			done, err := continuumStopResult(c.err)
			if c.wantErr {
				assert.ErrorIs(t, err, c.err)
				return
			}

			assert.NoError(t, err)
			assert.Equal(t, c.done, done)
		})
	}
}

func Test_Mock_Continuum_Deletion(t *testing.T) {
	a := assert.New(t)

	d := &continuumDeletion{}
	a.NoError(d.exhausted("thing"))

	// Each check of an accepted delete waits, until the checks run out.
	d.accepted()
	for range continuumMaxWaitChecks {
		err := d.wait("thing", "ACTIVE")

		var wait liberrors.ErrWaitResource
		a.True(errors.As(err, &wait))
		a.ErrorContains(err, "thing status is ACTIVE")
	}

	err := d.wait("thing", "ACTIVE")
	assertContinuumPlainError(t, err)
	a.ErrorContains(err, fmt.Sprintf("thing deletion did not complete after %d checks, status is ACTIVE",
		continuumMaxWaitChecks))

	// The next accepted delete starts a new wait.
	d.accepted()
	var wait liberrors.ErrWaitResource
	a.True(errors.As(d.wait("thing", "ACTIVE"), &wait))

	// A failed Remove is reported by the wait, with the status.
	removeErr := testContinuumConflict("DeleteThing")
	d.removeErr = removeErr
	err = d.wait("thing", "ACTIVE")
	assertContinuumPlainError(t, err)
	a.ErrorIs(err, removeErr)
	a.ErrorContains(err, "(status is ACTIVE)")

	d.accepted()
	a.Equal(continuumMaxDeleteAttempts, d.attempts)
	err = d.exhausted("thing")
	assertContinuumPlainError(t, err)
	a.ErrorContains(err, fmt.Sprintf("thing deletion did not complete after %d attempts", continuumMaxDeleteAttempts))
}
