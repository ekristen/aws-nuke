package resources

import (
	"context"
	"errors"
	"fmt"
	"testing"

	"github.com/gotidy/ptr"
	"github.com/stretchr/testify/assert"
	"go.uber.org/mock/gomock"

	amplifygen3types "github.com/aws/aws-sdk-go-v2/service/amplifygen3/types"
	"github.com/aws/smithy-go"

	liberrors "github.com/ekristen/libnuke/pkg/errors"
	"github.com/ekristen/libnuke/pkg/resource"

	"github.com/ekristen/aws-nuke/v3/mocks/mock_amplifygen3"
	"github.com/ekristen/aws-nuke/v3/pkg/nuke"
)

// amplifyGen3UnsupportedOpts are lister options for a region Amplify Gen 3 isn't in.
var amplifyGen3UnsupportedOpts = &nuke.ListerOpts{
	Region: &nuke.Region{
		Name: "us-west-1",
	},
	AccountID: testListerOpts.AccountID,
	Logger:    testListerOpts.Logger,
}

// testAG3Error wraps an Amplify Gen 3 error the way the SDK client returns it.
func testAG3Error(operation string, err error) error {
	return &smithy.OperationError{
		ServiceID:     "AmplifyGen3",
		OperationName: operation,
		Err:           err,
	}
}

func testAG3NotFound(operation string) error {
	return testAG3Error(operation, &amplifygen3types.ResourceNotFoundException{Message: ptr.String("not found")})
}

func testAG3Conflict(operation string) error {
	return testAG3Error(operation, &amplifygen3types.ConflictException{Message: ptr.String("conflict")})
}

func testAG3AccessDenied(operation string) error {
	return testAG3Error(operation, &amplifygen3types.AccessDeniedException{Message: ptr.String("denied")})
}

func testAG3Throttled(operation string) error {
	return testAG3Error(operation, &amplifygen3types.ThrottlingException{Message: ptr.String("slow down")})
}

func Test_Mock_AmplifyGen3_IsSupportedRegion(t *testing.T) {
	ag3 := &AmplifyGen3{}

	// Every region the service is in must be listed, or resources there would be skipped silently.
	supported := []string{
		"us-east-1", "us-east-2", "us-west-2",
		"ap-south-1", "ap-northeast-1", "ap-southeast-2",
		"eu-west-1", "eu-west-2", "eu-north-1",
	}
	for _, region := range supported {
		assert.True(t, ag3.IsSupportedRegion(region), region)
	}

	unsupported := []string{
		"us-west-1", "ca-central-1", "eu-central-1", "eu-west-3", "ap-southeast-1", "ap-northeast-2",
		"sa-east-1", "us-gov-west-1", "cn-north-1", "global", "",
	}
	for _, region := range unsupported {
		assert.False(t, ag3.IsSupportedRegion(region), region)
	}
}

func Test_Mock_AmplifyGen3_Tags(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_amplifygen3.NewMockAmplifyGen3API(ctrl)

	// Without an ARN there is nothing to look up, so no API call is made.
	a.Nil(amplifyGen3Tags(context.TODO(), mockSvc, testListerOpts.Logger, nil))

	mockSvc.EXPECT().
		ListTagsForResource(gomock.Any(), gomock.Any()).
		Return(nil, testAG3AccessDenied("ListTagsForResource"))

	a.Nil(amplifyGen3Tags(context.TODO(), mockSvc, testListerOpts.Logger, ptr.String("arn:aws:amplifygen3:us-east-2:012345678901:app/app-1")))
}

func Test_Mock_AmplifyGen3_WaitError(t *testing.T) {
	a := assert.New(t)

	var wait liberrors.ErrWaitResource

	for checks := 1; checks <= amplifyGen3MaxWaitChecks; checks++ {
		err := amplifyGen3WaitError(checks, "still deleting")
		if !a.True(errors.As(err, &wait), checks) {
			return
		}
	}

	// One check past the cap is a plain error, so the item fails and the delete is retried.
	err := amplifyGen3WaitError(amplifyGen3MaxWaitChecks+1, "still deleting")
	a.False(errors.As(err, &wait))
	a.ErrorContains(err, fmt.Sprintf("still deleting after %d checks", amplifyGen3MaxWaitChecks))
}

func Test_Mock_AmplifyGen3_SettledError(t *testing.T) {
	a := assert.New(t)

	removeErr := testAG3Conflict("DeleteNetworkConnector")
	err := amplifyGen3SettledError(removeErr, "ignored", "ACTIVE")
	a.ErrorIs(err, removeErr)
	a.ErrorContains(err, "status is ACTIVE")
	a.NotContains(err.Error(), "ignored")

	var conflict *amplifygen3types.ConflictException
	a.True(errors.As(err, &conflict))

	a.EqualError(amplifyGen3SettledError(nil, "not being deleted", "ACTIVE"), "not being deleted, status is ACTIVE")
}

func Test_Mock_AmplifyGen3_RemoveFailure(t *testing.T) {
	a := assert.New(t)

	a.Nil(amplifyGen3RemoveFailure(nil))
	a.Nil(amplifyGen3RemoveFailure(liberrors.ErrHoldResource("holding")))

	err := testAG3Conflict("DeleteDomainAssociation")
	a.ErrorIs(amplifyGen3RemoveFailure(err), err)
}

// A filtered re-list marks an item finished, which would hide a delete that is stuck, so only the environment
// type, which filters the production and preview environments, may implement Filter.
func Test_Mock_AmplifyGen3_NoStatusFilter(t *testing.T) {
	resources := []resource.Resource{
		&AmplifyGen3App{},
		&AmplifyGen3DomainAssociation{},
		&AmplifyGen3NetworkConnector{},
		&AmplifyGen3IntegrationConfiguration{},
		&AmplifyGen3IntegrationConnection{},
		&AmplifyGen3GitConnection{},
		&AmplifyGen3SourceUpload{},
	}

	for _, r := range resources {
		_, ok := r.(resource.Filter)
		assert.False(t, ok, fmt.Sprintf("%T", r))
	}
}

// String must not panic on a resource whose identifiers are missing.
func Test_Mock_AmplifyGen3_StringNilSafe(t *testing.T) {
	resources := []resource.Resource{
		&AmplifyGen3App{},
		&AmplifyGen3Environment{},
		&AmplifyGen3DomainAssociation{},
		&AmplifyGen3NetworkConnector{},
		&AmplifyGen3IntegrationConfiguration{},
		&AmplifyGen3IntegrationConnection{},
		&AmplifyGen3GitConnection{},
		&AmplifyGen3SourceUpload{},
	}

	for _, r := range resources {
		stringer, ok := r.(resource.LegacyStringer)
		if assert.True(t, ok, fmt.Sprintf("%T", r)) {
			assert.NotPanics(t, func() { _ = stringer.String() }, fmt.Sprintf("%T", r))
		}
	}
}
