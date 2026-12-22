package resources

import (
	"context"
	"errors"
	"testing"

	"github.com/gotidy/ptr"
	"github.com/stretchr/testify/assert"
	"go.uber.org/mock/gomock"

	awscontexttypes "github.com/aws/aws-sdk-go-v2/service/context/types"
	"github.com/aws/smithy-go"

	liberrors "github.com/ekristen/libnuke/pkg/errors"

	"github.com/ekristen/aws-nuke/v3/mocks/mock_awscontext"
	"github.com/ekristen/aws-nuke/v3/pkg/nuke"
)

// awsContextTestOpts are lister options for a region AWS Context is in.
var awsContextTestOpts = &nuke.ListerOpts{
	Region: &nuke.Region{
		Name: "us-east-1",
	},
	AccountID: testListerOpts.AccountID,
	Logger:    testListerOpts.Logger,
}

// awsContextUnsupportedOpts are lister options for a region AWS Context isn't in.
var awsContextUnsupportedOpts = &nuke.ListerOpts{
	Region: &nuke.Region{
		Name: "us-east-2",
	},
	AccountID: testListerOpts.AccountID,
	Logger:    testListerOpts.Logger,
}

// testAWSContextError wraps an error the way the SDK client returns it.
func testAWSContextError(operation string, err error) error {
	return &smithy.OperationError{
		ServiceID:     "Context",
		OperationName: operation,
		Err:           err,
	}
}

func testAWSContextNotFound(operation string) error {
	return testAWSContextError(operation, &awscontexttypes.ResourceNotFoundException{Message: ptr.String("not found")})
}

func testAWSContextThrottled(operation string) error {
	return testAWSContextError(operation, &awscontexttypes.ThrottlingException{Message: ptr.String("slow down")})
}

func testAWSContextConflict(operation string, resourceType awscontexttypes.ResourceType) error {
	return testAWSContextError(operation, &awscontexttypes.ConflictException{
		Message:      ptr.String("conflict"),
		ResourceType: resourceType,
	})
}

func Test_Mock_AWSContext_IsSupportedRegion(t *testing.T) {
	a := &AWSContext{}

	// Every region the service is in must be listed, or resources there would be skipped silently.
	for _, region := range []string{"us-east-1", "us-west-2", "eu-west-1"} {
		assert.True(t, a.IsSupportedRegion(region), region)
	}

	unsupported := []string{"us-east-2", "us-west-1", "eu-west-2", "eu-central-1", "ap-northeast-1", "us-gov-west-1", "cn-north-1", ""}
	for _, region := range unsupported {
		assert.False(t, a.IsSupportedRegion(region), region)
	}
}

func Test_Mock_AWSContext_Tags(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	// No expectations: a summary without an ARN must not look up tags.
	mockSvc := mock_awscontext.NewMockAWSContextAPI(ctrl)

	a.Nil(awsContextTags(context.TODO(), mockSvc, testListerOpts.Logger, nil))
}

func Test_Mock_AWSContext_String(t *testing.T) {
	a := assert.New(t)

	a.Equal("name-1", awsContextString(ptr.String("name-1"), ptr.String("id-1")))
	a.Equal("id-1", awsContextString(nil, ptr.String("id-1")))
	a.Equal("id-1", awsContextString(ptr.String(""), ptr.String("id-1")))
	a.Equal("", awsContextString(nil, nil))
}

func Test_Mock_AWSContext_RemoveFailure(t *testing.T) {
	a := assert.New(t)

	removeErr := errors.New("failed")
	a.Nil(awsContextRemoveFailure(nil))
	a.Nil(awsContextRemoveFailure(liberrors.ErrHoldResource("held")))
	a.Equal(removeErr, awsContextRemoveFailure(removeErr))
}

func Test_Mock_AWSContext_SettledError(t *testing.T) {
	a := assert.New(t)

	err := awsContextSettledError(nil, "resource is not being deleted", "ACTIVE")
	a.EqualError(err, "resource is not being deleted, status is ACTIVE")

	removeErr := testAWSContextThrottled("DeleteAgentContext")
	err = awsContextSettledError(removeErr, "resource is not being deleted", "ACTIVE")
	a.ErrorIs(err, removeErr)
	a.ErrorContains(err, "ThrottlingException")
	a.ErrorContains(err, "(status is ACTIVE)")
}

// The count is of checks in which AWS Context no longer returned the resource, not of all checks since the
// delete. A nil lets libnuke list the resource again, which finishes the item if it is gone.
func Test_Mock_AWSContext_ListedError(t *testing.T) {
	a := assert.New(t)

	a.Nil(awsContextListedError(1, nil, "resource"))
	a.Nil(awsContextListedError(awsContextMaxWaitChecks, nil, "resource"))

	err := awsContextListedError(awsContextMaxWaitChecks+1, nil, "resource")
	a.ErrorContains(err, "resource is still listed")

	var wait liberrors.ErrWaitResource
	a.False(errors.As(err, &wait))

	// A failed Remove, including the one that reports the delete-attempt cap, doesn't keep a resource that is
	// gone from being listed again. Only one that stays listed gets the Remove error back.
	removeErr := errors.New("deletion did not complete after 3 attempts")
	a.Nil(awsContextListedError(1, removeErr, "resource"))
	a.Nil(awsContextListedError(awsContextMaxWaitChecks, removeErr, "resource"))
	a.Equal(removeErr, awsContextListedError(awsContextMaxWaitChecks+1, removeErr, "resource"))
}
